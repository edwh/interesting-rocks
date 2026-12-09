// The app's third-party list, made at build from what ships (architecture.md section 12, D-ARCH-28).
//
// A Rollup plugin on the client build collects the module ids that made it into the bundle, maps each to its
// package and writes the list with the licence texts:
//   - into the build as `_nuxt/licences.json` beside the scripts (the Open-source licences page fetches it), so the
//     list in the app is always the list of that build;
//   - into mobile/app/assets/licences.json, the committed copy that scripts/app/check-licences.mjs checks
//     against the allow-list (rewritten only when it changes).
// The fonts are not modules, so they are added from app/assets/fonts. The overview map's data licence is a data
// credit and is shown on the Credits page instead.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { addVitePlugin, defineNuxtModule } from '@nuxt/kit'
import type { Plugin } from 'vite'
import { androidRows } from './android.mjs'
import type { AndroidLicences } from './android.mjs'
import { collectLicences, licenceFileText, npmPackageReader } from './collect.mjs'
import type { ExtraLicence } from './collect.mjs'

/** The name the list is served under, beside the built scripts. */
export const LICENCES_FILE = 'licences.json'

const FONTS: { name: string; file: string; homepage: string }[] = [
  { name: 'Newsreader', file: 'Newsreader-OFL.txt', homepage: 'https://github.com/productiontype/Newsreader' },
  { name: 'IBM Plex Sans', file: 'IBM-Plex-Sans-OFL.txt', homepage: 'https://github.com/IBM/plex' },
  { name: 'IBM Plex Mono', file: 'IBM-Plex-Mono-OFL.txt', homepage: 'https://github.com/IBM/plex' },
]

/** The bundled fonts as rows, their versions read from the header of fonts.css. */
export function fontRows(fontsDir: string): ExtraLicence[] {
  // The header comment wraps over lines that start with " * ".
  const css = readFileSync(join(fontsDir, 'fonts.css'), 'utf8').replace(/\s*\n\s*\*\s*/g, ' ')
  return FONTS.map((f) => {
    const m = new RegExp(`${f.name} (\\d+\\.\\d+\\.\\d+)`).exec(css)
    if (!m?.[1]) throw new Error(`licences: no version for ${f.name} in fonts.css`)
    return { name: f.name, version: m[1], licence: 'OFL-1.1', homepage: f.homepage, text: readFileSync(join(fontsDir, 'LICENSES', f.file), 'utf8') }
  })
}

/**
 * The licence texts the build carries for packages that ship none of their own (texts/index.json: package name to file).
 * Used only when the package folder has no licence file; a package that has one keeps its own text.
 */
export function carriedLicences(dir = join(dirname(fileURLToPath(import.meta.url)), 'texts')): (name: string) => string | null {
  const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as Record<string, string>
  return (name) => {
    const file = index[name]
    return file === undefined ? null : readFileSync(join(dir, file), 'utf8')
  }
}

const HERE = dirname(fileURLToPath(import.meta.url))
/** The rules for the native libraries of the APK and the release build's resolved list (review 2, AP-04). */
export const ANDROID_LICENCES = join(HERE, '..', '..', '..', 'scripts', 'app', 'android-licences.json')

/**
 * The native libraries as rows (android.mjs): the APK holds them though the bundle does not, so the list in the app
 * names them too. scripts/app/check-licences.mjs fails when the rules no longer match what Gradle resolves.
 */
export function nativeRows(o: { file?: string; textsDir?: string; nodeModules: string }): { rows: ExtraLicence[]; problems: string[] } {
  const file = JSON.parse(readFileSync(o.file ?? ANDROID_LICENCES, 'utf8')) as AndroidLicences
  const textsDir = o.textsDir ?? join(HERE, 'texts')
  const carried = carriedLicences(textsDir)
  return androidRows(file, {
    text: (name) => (/^[A-Za-z0-9_.-]+$/.test(name) ? reader.readFile(join(textsDir, name)) : null),
    npm: npmPackageReader(reader, o.nodeModules, carried),
  })
}

const reader = {
  readFile(path: string): string | null {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  },
  listDir(path: string): string[] {
    try {
      return readdirSync(path)
    } catch {
      return []
    }
  },
}

export function licencesPlugin(o: { srcDir: string; assetsDir: string; exclude: string[] }): Plugin {
  return {
    name: 'rocks-licences',
    apply: 'build',
    generateBundle(_options, bundle) {
      const ids: string[] = []
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') continue
        for (const [id, m] of Object.entries(item.modules)) if (m.renderedLength > 0) ids.push(id)
      }
      const native = nativeRows({ nodeModules: join(o.srcDir, '..', 'node_modules') })
      const extra = [...fontRows(join(o.srcDir, 'assets', 'fonts')), ...native.rows]
      const r = collectLicences(ids, reader, { exclude: o.exclude, extra, carried: carriedLicences() })
      for (const p of [...native.problems, ...r.problems]) this.warn(`licences: ${p}`)
      const text = licenceFileText(r)
      this.emitFile({ type: 'asset', fileName: `${o.assetsDir}${LICENCES_FILE}`, source: text })
      const committed = join(o.srcDir, 'assets', 'licences.json')
      if (!existsSync(committed) || readFileSync(committed, 'utf8') !== text) writeFileSync(committed, text)
    },
  }
}

export default defineNuxtModule({
  meta: { name: 'rocks-licences' },
  setup(_options, nuxt) {
    // Beside the scripts: the folder Nuxt serves the build's files from ('/_nuxt/' unless configured).
    const assetsDir = nuxt.options.app.buildAssetsDir.replace(/^\/+/, '')
    addVitePlugin(licencesPlugin({ srcDir: nuxt.options.srcDir, assetsDir, exclude: ['interesting-rocks-mobile', '@rocks/core', 'rocks-core'] }), {
      server: false,
    })
  },
})
