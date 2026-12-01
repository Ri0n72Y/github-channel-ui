import {ProbeError,personalInstallationRejection} from '../../github-access/server/_installation-probe.mjs'
import { writeContext } from '../../github-access/server/_issue-interaction.mjs'
import { memberWriteCapability, registerMember } from './_repo-member-write.mjs'
import { reply, issueError, paramsFor } from './_repo-home-access.mjs'
async function classify(response, uncertain=false) {
  const body=await response.json()
  const definite=!uncertain&&[400,401,403,404,405,409,410,413,415,422].includes(response.status)
  return Response.json({error:typeof body.error==='string'?body.error:'成员写入失败',
    state:definite?(body.state==='repo_access_required'?'repo_access_required':'rejected'):'unknown',
    outcomeUnknown:!definite},{status:response.status,headers:response.headers})
}
/** @summary Authorize each explicit same-origin submission before Bot Commit or maintenance PR. */
export default {
  async fetch(request) {
    let context
    try { context = await writeContext(request, { dynamicInstallation: true }) }
    catch { return reply({ error: 'OAuth 会话检查失败' }, 503) }
    if (context.error) {
      const detail=await context.error.clone().json()
      if(typeof detail.state==='string'&&detail.state.startsWith('account_installation_'))return context.error
      return classify(context.error)
    }
    const { owner, repo, branch, member, actorId } = context.body
    try {
      const query = new URL('https://example.invalid/?owner=' + encodeURIComponent(owner) +
        '&repo=' + encodeURIComponent(repo) + '&branch=' + encodeURIComponent(branch || ''))
      const target = paramsFor({ url: query.href })
      if (target.branch !== branch) return reply({ error: '目标分支无效',state:'rejected',outcomeUnknown:false }, 400)
      const capability = await memberWriteCapability({
        owner, repo, branch, userToken: context.token, personalActor:context.personalActor,
      })
      if(!Number.isSafeInteger(actorId)||actorId!==capability.user.id)return reply({error:'当前 GitHub 操作者已变化',state:'rejected',outcomeUnknown:false},403)
      const result = await registerMember(capability, branch, member)
      return reply({ ...result, requestedBy: capability.user.login }, result.status === 'pending_pr' ? 202 : 201)
    } catch (error) { if(error instanceof ProbeError&&(error.state?.startsWith('account_installation_')||error.state==='actor_changed'))return personalInstallationRejection(error);return classify(issueError(error),error?.unknownResult===true) }
  },
}
