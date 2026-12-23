import { assert, test } from 'orca/testing'
import { runTool } from './tool-run'

test('a letter cut in two by the end of a chunk is still that letter', async () => {
  const script = 'const w=(a)=>process.stdout.write(Buffer.from(a));w([99,97,102,195]);setTimeout(()=>w([169]),200)'
  const { ok, stdout, message } = await runTool('node', `"${process.execPath}" -e "${script}"`, '.', process.env, 20_000)
  assert.equal(ok, true, message)
  assert.equal(stdout, 'café')
})
