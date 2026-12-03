import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const root = resolve(import.meta.dirname, '..')
let server, View
before(async () => {
  server = await createServer({ root, configFile: false, logLevel: 'silent',
    plugins: [react()], server: { middlewareMode: true } })
  View = (await server.ssrLoadModule('/plugins/topic-page/src/TopicPageView.tsx')).default
})
after(async () => { await server?.close() })

function render(options = {}) {
  return renderToStaticMarkup(createElement(View, {
    owner: 'sample', repo: 'repo', snapshot: options.snapshot || null,
    projects: options.projects || [], loading: options.loading || false,
    error: options.error || null, windowExhausted: options.windowExhausted || false,
    report: options.report || { open: false, title: '', body: '',
      message: '', pending: false, checking: false, uncertain: false, url: '' },
    canReport: options.canReport || false, writeEnabled: options.writeEnabled || false,
    onRetry() {}, onOpenReport() {}, onCloseReport() {},
    onReportTitleChange() {}, onReportBodyChange() {}, onSubmitReport() {},
  }))
}
const meta = {
  repository: { owner: 'sample', name: 'repo', full_name: 'sample/repo',
    html_url: 'https://github.com/sample/repo' },
  readme: 'Before H1\n# Real Topic\nDescription\nemail: team@example.org\ndatetime: November',
  coverUrl: null,
  config: { topic: 'labourchain', whitelist: true },
  allowedRepositories: ['member/project'],
}
const project = { full_name: 'member/project', name: 'project',
  owner: 'member', description: 'Project', html_url: 'https://github.com/member/project',
  stargazers_count: 1, language: 'TypeScript' }

test('B1-1 incomplete GitHub Search renders retryable failure, never an empty result', () => {
  const html = render({ error: Object.assign(
    new Error('GitHub Topic Search 结果不完整，请重试读取'),
    { stage: 'topic-search', status: 502 }) })
  assert.match(html, /暂时无法读取项目/)
  assert.match(html, /GitHub Topic Search 结果不完整/)
  assert.match(html, /重新加载/)
  assert.doesNotMatch(html, /aria-label="刷新项目"/)
  assert.doesNotMatch(html, /暂无项目/)
  assert.doesNotMatch(html, /1000 条可访问上限/)
  assert.doesNotMatch(render({snapshot:meta,windowExhausted:true}),/暂无项目/)
  const search404=render({snapshot:meta,error:Object.assign(Error('controlled search 404'),{stage:'topic-search',status:404})})
  assert.match(search404,/Real Topic/)
  assert.match(search404,/暂时无法读取项目/)
  assert.match(search404,/controlled search 404/)
  assert.doesNotMatch(search404,/活动不存在或无法访问|暂无项目/)
  const source404=render({error:Object.assign(Error('controlled source 404'),{stage:'source',status:404})})
  assert.match(source404,/活动不存在或无法访问/)
})



test('initial project loading uses the same Masonry items and accessible status without project links',()=>{
 const html=render({loading:true})
 assert.match(html,/role="status" aria-label="正在加载项目"/)
 assert.equal((html.match(/data-topic-masonry-item=""/g)||[]).length,5)
 assert.doesNotMatch(html,/role="listitem"|暂无项目/)
})
