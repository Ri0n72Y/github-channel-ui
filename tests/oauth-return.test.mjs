import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { FLOW_COOKIE, newFlow, readFlow, validLoginReturnPath } from '../api/_oauth.mjs'

test('OAuth return targets are explicitly allowlisted', () => {
  assert.equal(validLoginReturnPath('/installation-probe.html'), '/')
  assert.equal(validLoginReturnPath('/repository-create'),'/repository-create')
  assert.equal(validLoginReturnPath('/repository-create/repo'),'/repository-create/repo')
  for(const path of ['/repository-create/','/repository-create?next=evil','/repository-create#x','/repository%2dcreate','/REPOSITORY-CREATE'])assert.equal(validLoginReturnPath(path),'/')
  for (const path of ['/sample/repo','/sample/repo/members','/sample/repo/members/register',
    '/sample/repo/config','/sample/repo/config/venture','/sample/repo/config/labourchain','/sample/repo/config/topic','/sample/repo/channels','/sample/repo/issues/28']) {
    assert.equal(validLoginReturnPath(path), path)
  }
  assert.equal(validLoginReturnPath('/topic/sample/repo'), '/topic/sample/repo')
  assert.equal(validLoginReturnPath('/sample/repo/issues/new'),'/sample/repo/issues/new')
  assert.equal(validLoginReturnPath('/sample/repo/issues/new?channel=ideas'),'/sample/repo/issues/new?channel=ideas')
  for(const bad of ['/sample/repo/issues/1?channel=ideas','/sample/repo/issues/new?channel=ideas&next=evil','/sample/repo/issues/new?channel=%2f','/sample/repo/issues/new?channel=ideas#other','/api/repo/issues/new?channel=ideas','/sample/repo/issues/new?channel=ideas&channel=other','/sample/repo/issues/new?channel=ideas\n'])assert.equal(validLoginReturnPath(bad),'/')
  assert.equal(validLoginReturnPath('/sample/repo/issues'),'/sample/repo/issues')
  assert.equal(validLoginReturnPath('/sample/..'),'/')
  for (const input of ['//evil.example', 'https://evil.example', '/api/github-callback', '/assets/repo', '/assets/repo/issues/1', '/installation-probe.html?next=evil', '/sample/repo/issues/28?next=evil',
    '/sample/repo/issues/0', '/sample/repo/issues/a', '/sample/repo/issues/28/extra', '/topic/bad/name/extra',
    '/topic/sample/repo?next=evil', '/api/github-logout', '/sample/repo?next=evil',
    '/sample/repo/../../api/github-callback', '/sample/repo/channels?unsafe=1', null]) {
    assert.equal(validLoginReturnPath(input), '/')
  }
})

test('OAuth flow seals a validated return target and rejects mismatched state', () => {
  const key = randomBytes(32)
  for (const [input, expected] of [
    [undefined, '/'],
    ['/installation-probe.html', '/'],
    ['/repository-create','/repository-create'],
    ['/sample/repo/issues/28', '/sample/repo/issues/28'],
    ['/sample/repo/issues/new?channel=ideas','/sample/repo/issues/new?channel=ideas'],
    ['/OwNeR/RePo/ISSUES/28', '/OwNeR/RePo/issues/28'],
    ['https://evil.example', '/'],
  ]) {
    const flow = newFlow(key, input)
    const request = new Request('https://example.test/api/github-callback', {
      headers: { cookie: FLOW_COOKIE + '=' + flow.cookie },
    })
    assert.equal(readFlow(request, key, flow.state)?.returnPath, expected, input)
    assert.equal(readFlow(request, key, 'invalid'), null)
    assert.equal(readFlow(request, randomBytes(32), flow.state), null)
  }
})

test('#115 OAuth canonicalizes only static route segments and preserves repository identity', () => {
  const cases = [
    ['/OwNeR/RePo','/OwNeR/RePo'],
    ['/OwNeR/ISSUES','/OwNeR/ISSUES'],
    ['/OwNeR/RePo/ISSUES','/OwNeR/RePo/issues'],
    ['/OwNeR/RePo/iSsUeS/NeW','/OwNeR/RePo/issues/new'],
    ['/OwNeR/RePo/ISSUES/28','/OwNeR/RePo/issues/28'],
    ['/OwNeR/RePo/MeMbErS','/OwNeR/RePo/members'],
    ['/OwNeR/RePo/MEMBERS/REGISTER','/OwNeR/RePo/members/register'],
    ['/OwNeR/RePo/CONFIG','/OwNeR/RePo/config'],
    ['/OwNeR/RePo/CONFIG/VENTURE','/OwNeR/RePo/config/venture'],
    ['/OwNeR/RePo/CONFIG/LABOURCHAIN','/OwNeR/RePo/config/labourchain'],
    ['/OwNeR/RePo/CONFIG/TOPIC','/OwNeR/RePo/config/topic'],
    ['/OwNeR/RePo/CHANNELS','/OwNeR/RePo/channels'],
    ['/OwNeR/RePo/ISSUES/','/OwNeR/RePo/issues/'],
    ['/Topic/OwNeR/RePo','/topic/OwNeR/RePo'],
    ['/TOPIC/OwNeR/CONFIG','/topic/OwNeR/CONFIG'],
    ['/ToPiC/RePo/CHANNELS','/topic/RePo/CHANNELS'],
    ['/ToPiC/RePo/MEMBERS','/topic/RePo/MEMBERS'],
    ['/ToPiC/RePo/ISSUES','/topic/RePo/ISSUES'],
    ['/TOPIC/Api/Repo','/topic/Api/Repo'],
    ['/Topic/RePo','/Topic/RePo'],
    ['/Topic/RePo/ISSUES/28','/Topic/RePo/issues/28'],
    ['/Topic/RePo/MEMBERS/REGISTER','/Topic/RePo/members/register'],
  ]
  for (const [input, expected] of cases) {
    assert.equal(validLoginReturnPath(input), expected, input)
    assert.equal(validLoginReturnPath(expected), expected, 'idempotence: '+input)
  }
  for (const input of [
    '/API/RePo','/AsSeTs/RePo/ISSUES/1','/PLAYGROUND/RePo','/OwNeR/RePo/UNKNOWN',
    '/OwNeR/RePo/REPOSITORY','/OwNeR/RePo/TOPIC','/OwNeR/RePo/ISSUE',
    '/OwNeR/RePo/ISSUES/01','/OwNeR/RePo/ISSUES/9007199254740992',
    '/OwNeR/RePo/MEMBERS/UNKNOWN','/OwNeR/RePo/ISSUES/NEW/extra',
    '/OwNeR/RePo/ISSUES//','/OwNeR//ISSUES','//evil.example/ISSUES',
    '/OwNeR/RePo/ISSUES?next=evil','/OwNeR/RePo/ISSUES#evil',
    '/OwNeR/RePo/%49SSUES','/OwNeR/RePo/ISSUES%2F1','/OwNeR/RePo/ISSUES\\1',
    '/OwNeR/../ISSUES','/OwNeR/RePo/ISSUES/1\n','/INSTALLATION-PROBE.HTML',
  ]) assert.equal(validLoginReturnPath(input),'/',input)
})


test('activity creation OAuth return accepts only the canonical three-parameter route',()=>{
 const path='/repository-create?topic=labourchain&sourceOwner=sample&sourceRepo=repo'
 assert.equal(validLoginReturnPath(path),path)
 const key=randomBytes(32),flow=newFlow(key,path)
 assert.equal(readFlow(new Request('https://example.test/api/github-callback',{headers:{cookie:FLOW_COOKIE+'='+flow.cookie}}),key,flow.state)?.returnPath,path)
 for(const value of [path+'&next=evil',path+'&topic=other',path.replace('topic=','Topic='),path.replace('labourchain','LabourChain'),path.replace('repo','%72epo'),path+'#x',path+'\n',path.replace('sourceRepo=repo','sourceRepo=..'),'/repository-create?sourceOwner=sample&sourceRepo=repo&topic=labourchain'])
  assert.equal(validLoginReturnPath(value),'/')
})
