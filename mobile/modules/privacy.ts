// The privacy notice inside the app (ux.md S-21): core/text/privacy.en-GB.md with the owner's values filled in at
// build, as the virtual module `#rocks-privacy` (its default export is the notice as Markdown text; `contact` is the owner's
// contact address alone, empty when the build was not given one).
//
// The values come from the same environment as the server's (ux.md, server.md section on owner configuration):
//   OWNER_NAME, OWNER_CONTACT_EMAIL, OWNER_MAILER_NAME (the mail provider), OWNER_DELETE_URL, OWNER_LOG_DAYS.
// A value not given stays as its placeholder ({owner} and so on), so the gap shows; the handover lists them as to
// be filled before any store release (REQ-17).
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { addTemplate, addTypeTemplate, defineNuxtModule } from '@nuxt/kit'
import { PRIVACY_VALUES, fillPrivacy } from '../app/components/about/privacy'
import type { PrivacyValues } from '../app/components/about/privacy'

const NOTICE = fileURLToPath(new URL('../../core/text/privacy.en-GB.md', import.meta.url))

/** The environment variable for each placeholder of the notice. */
export const OWNER_ENV: PrivacyValues = {
  owner: 'OWNER_NAME',
  contact: 'OWNER_CONTACT_EMAIL',
  mailer: 'OWNER_MAILER_NAME',
  delete_url: 'OWNER_DELETE_URL',
  log_days: 'OWNER_LOG_DAYS',
}

function ownerValues(env: Record<string, string | undefined>): PrivacyValues {
  return Object.fromEntries(PRIVACY_VALUES.map((k) => [k, (env[OWNER_ENV[k]] ?? '').trim()])) as PrivacyValues
}

export default defineNuxtModule({
  meta: { name: 'rocks-privacy' },
  setup(_options, nuxt) {
    const tpl = addTemplate({
      filename: 'rocks/privacy.mjs',
      // `contact` is also given alone, for the photo rules and the report of a photo (photos.md 9.2: published contact)
      getContents: () => {
        const values = ownerValues(process.env)
        return `export default ${JSON.stringify(fillPrivacy(readFileSync(NOTICE, 'utf8'), values))}\nexport const contact = ${JSON.stringify(values.contact)}\n`
      },
      write: true,
    })
    nuxt.options.alias['#rocks-privacy'] = tpl.dst
    addTypeTemplate({
      filename: 'types/rocks-privacy.d.ts',
      getContents: () => "declare module '#rocks-privacy' {\n  const notice: string\n  export default notice\n  export const contact: string\n}\n",
    })
  },
})
