import { paramsFor, reply, issueError } from './_repo-home-access.mjs'
import {ProbeError,personalInstallationRejection} from '../../github-access/server/_installation-probe.mjs'
import { capabilityFromRequest } from './_repo-member-write.mjs'
/** @summary Report confirmed GitHub OAuth operator, App permissions, and protected branch status. */
export default {
  async fetch(request) {
    if (request.method !== 'GET') return reply({ error: 'Method not allowed' }, 405)
    try {
      const { owner, repo, branch } = paramsFor(request)
      const result = await capabilityFromRequest(request, owner, repo,new URL(request.url).searchParams.has('branch')?branch:undefined)
      return reply({ user: result.user, branch:result.branch,headSha:result.branchHead,fileSha:result.fileSha, protected: result.protectedBranch,
        mode: result.protectedBranch ? 'pr' : 'commit' })
    } catch (error) { if(error instanceof ProbeError&&(error.state?.startsWith('account_installation_')||error.state==='actor_changed'))return personalInstallationRejection(error);return issueError(error) }
  },
}
