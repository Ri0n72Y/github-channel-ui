import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const root = resolve(import.meta.dirname, '..')
let server, trustedMemberResultUrl

before(async () => {
  server = await createServer({
    root, configFile: false, logLevel: 'silent',
    plugins: [react()], server: { middlewareMode: true },
  })
  const registration = await server.ssrLoadModule('/plugins/repo-home/src/MemberRegisterPage.tsx')
  trustedMemberResultUrl = registration.trustedMemberResultUrl
})
after(async () => { await server?.close() })

test('member registration exposes only exact GitHub PR and Commit destinations', () => {
  const sha = 'a'.repeat(40)
  const result = {status:'pending_pr',url:'https://github.com/sample/repo/pull/17',sha,requestedBy:'operator'}
  assert.equal(trustedMemberResultUrl(result,'sample','repo'),result.url)
  const committed = {status:'committed',url:'https://github.com/sample/repo/commit/'+sha,sha,requestedBy:'operator'}
  assert.equal(trustedMemberResultUrl(committed,'sample','repo'),committed.url)
  assert.equal(trustedMemberResultUrl({...result,sha:undefined},'sample','repo'),null)
  assert.equal(trustedMemberResultUrl({...committed,sha:'b'.repeat(40)},'sample','repo'),null)
  for(const url of [
    'https://github.com/other/repo/pull/17','https://github.com/sample/repo/issues/17',
    'https://github.com.evil.test/sample/repo/pull/17','http://github.com/sample/repo/pull/17',
    'https://github.com/sample/repo/pull/17?next=other','javascript:alert(1)',
  ]) assert.equal(trustedMemberResultUrl({...result,url},'sample','repo'),null,url)
  assert.equal(trustedMemberResultUrl({...committed,url:'https://github.com/sample/repo/commit/a'},'sample','repo'),null)
})
test('Repo title cover accepts configured HTTP(S) images and rejects invalid URLs',async()=>{
 const mod=await server.ssrLoadModule('/plugins/repo-home/src/RepoHomePage.tsx')
 for(const url of ['https://raw.githubusercontent.com/sample/repo/'+'a'.repeat(40)+'/banner.png',
   'https://cdn.example.test/render?size=large#preview','http://cdn.example.test:8080/image.svg','https://raw.githubusercontent.com/other/repo/main/image'])
   assert.equal(mod.safeRepoTitleCover(url,'sample','repo'),url)
 for(const url of ['javascript:alert(1)','data:image/png;base64,AA','file:///banner.png','//cdn.example.test/image',
   'https://user:pass@cdn.example.test/image','https://cdn.example.test:bad/image','https://cdn.example.test/image\n','https://'])
   assert.equal(mod.safeRepoTitleCover(url,'sample','repo'),null,url)
})
