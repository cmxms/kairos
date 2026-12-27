import {readFileSync} from 'node:fs'
import {parseEnv} from 'node:util'
import {isAbsolute} from 'node:path'

function readConfig(file, optional=false) {
  try {
    const text = readFileSync(file, 'utf8')
    // A shared credential file may contain unrelated settings. Parse only our key.
    return parseEnv(optional ? text : text.match(/^\s*(?:export\s+)?TRADIER_API_KEY\s*=.*$/m)?.[0] ?? '')
  } catch (error) {
    if (optional && error.code === 'ENOENT') return {}
    throw new Error('Cannot read Kairos credential configuration. Check .env and KAIROS_CREDENTIAL_FILE.')
  }
}

export function authenticate(env=process.env, config=new URL('../.env', import.meta.url)) {
  const local = env.TRADIER_API_KEY || env.TRADIER_TOKEN ? {} : readConfig(config, true)
  const file = env.KAIROS_CREDENTIAL_FILE || local.KAIROS_CREDENTIAL_FILE
  let key = env.TRADIER_API_KEY || env.TRADIER_TOKEN || local.TRADIER_API_KEY
  if (!key && file) {
    if (!isAbsolute(file)) throw new Error('KAIROS_CREDENTIAL_FILE must be an absolute path.')
    key = readConfig(file).TRADIER_API_KEY
  }
  if (!key?.trim()) throw new Error('Set TRADIER_API_KEY in the environment or Kairos .env.')
  env.TRADIER_TOKEN = key.trim()
}
