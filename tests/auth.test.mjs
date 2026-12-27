import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {authenticate} from '../src/auth.mjs'

test('credentials load without importing unrelated settings or requiring a local file', t => {
  const dir = mkdtempSync(join(tmpdir(), 'kairos-auth-'))
  t.after(() => rmSync(dir, {recursive:true, force:true}))
  const config = join(dir, '.env')
  const credentials = join(dir, 'other settings.env')
  assert.throws(() => authenticate({}, config), /TRADIER_API_KEY/)
  const external = {TRADIER_API_KEY:'external'}
  authenticate(external, config)
  assert.equal(external.TRADIER_TOKEN, 'external')
  writeFileSync(config, 'TRADIER_API_KEY=local')
  const local = {}
  authenticate(local, config)
  assert.deepEqual(local, {TRADIER_TOKEN:'local'})
  writeFileSync(credentials, 'TRADIER_API_KEY="fixture"\nUNRELATED=unused')
  writeFileSync(config, `KAIROS_CREDENTIAL_FILE='${credentials}'`)
  const linked = {}
  authenticate(linked, config)
  assert.deepEqual(linked, {TRADIER_TOKEN:'fixture'})
})
