// The credit of a photo is the author's name (REQ-03, REQ-13; WEB-071, BUG-023): the cleaning rules, and every photo of the
// real data run through them.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { artistName, cleanArtist, fallbackArtist } from './lib/artist.mjs'
import { DatabaseSync } from 'node:sqlite'
import { ROOT, buildFixture, removeScratch, scratch } from './lib/fixtures.mjs'

const CASES = [
  // names as typed stay as they are
  ['Peter_Glyn', 'Peter_Glyn'],
  ['Dave.Dunford', 'Dave.Dunford'],
  ['Kirsty S. Ross', 'Kirsty S. Ross'],
  ['Roger  Kidd', 'Roger Kidd'],
  ['Geograph Project Archive', 'Geograph Project Archive'],
  // the wrappers and the remains of the page they were copied from
  ['Photograph by Mike Peel (www.mikepeel.net).', 'Mike Peel'],
  ['Photo: Anthony Tan (anthony.tan@greenworm.net). Sculpture/boulder: Andy Goldsworthy', 'Anthony Tan'],
  ['Mtaylor848 (talk)', 'Mtaylor848'],
  ['AnemoneProjectors - Peter O\'Connor (talk; Flickr)', 'AnemoneProjectors'],
  ['Mattbuck (talk · contribs)', 'Mattbuck'],
  ['Chris_huh (talk) (Uploads)', 'Chris_huh'],
  ['Nabokov (talk). Required citation is "Photo by Tom Oates".', 'Nabokov'],
  ['No machine-readable author provided. Jcg2006 assumed (based on copyright claims).', 'Jcg2006'],
  ['No machine-readable author provided. Maccoinnich~commonswiki assumed (based on c', 'Maccoinnich'],
  ["Kolforn (Kolforn) I'd appreciate if you could mail me (Kolforn@gmail.com) if you", 'Kolforn'],
  ['Mark Longair https://www.flickr.com/photos/mhl20/', 'Mark Longair'],
  ['Immanuel Giel 15:19, 24 September 2007 (UTC)', 'Immanuel Giel'],
  ['Jerrye &amp; Roy Klotz, MD', 'Jerrye & Roy Klotz, MD'],
  ['&lt;&lt;graham&gt;&gt; from London, UK', 'graham from London, UK'],
  ['<a href="https://commons.wikimedia.org/wiki/User:X">Xavier Name</a>', 'Xavier Name'],
  ['Diliff; edited by jjron - crop of text and selective adjustment to levels and sh', 'Diliff'],
  ['Ad Meskens You are free to use this picture for any purpose as long as you credi', 'Ad Meskens'],
  ['© Copyright Stephen Pointer and licensed for reuse under this Creative Commons L', 'Stephen Pointer'],
  // no name in it
  ['.mw-parser-output .messagebox{margin:4px 0;width:auto;border-collapse:collapse;b', null],
  ['The original uploader was Snowmanradio at English Wikipedia. (Original text: sno', null],
  ['Please respect the Creative Commons Attribution-ShareAlike license that this ima', null],
  ['This image photographed by Brian Burnell with permission was uploaded to Commons', null],
  ['Midford_Castle.jpg: Brian Robert Marshall\nderivative work: Wildhartlivie (talk)', null],
  ['No machine-readable author provided. Maccoinnich', null],
]

describe('the credit of a photo', () => {
  test('DB-ART-01 the cleaning rules, case by case: markup, "(talk)", "Photo by", addresses and sentences cut off go; names stay [REQ-03][REQ-13]', () => {
    for (const [raw, want] of CASES) assert.equal(artistName(raw), want, JSON.stringify(raw))
  })

  test('DB-ART-02 a string with no name becomes a plain credit for its page, never "unknown" and never the junk [REQ-03][REQ-13]', () => {
    assert.equal(cleanArtist('.mw-parser-output .x{a:b}', 'https://commons.wikimedia.org/wiki/File:A.jpg'), 'Wikimedia Commons user')
    assert.equal(cleanArtist('The original uploader was X', 'https://www.geograph.org.uk/photo/1'), 'Geograph contributor')
    assert.equal(fallbackArtist(undefined), 'Wikimedia Commons user')
    assert.equal(cleanArtist('Mike Peel', 'https://commons.wikimedia.org/wiki/File:A.jpg'), 'Mike Peel')
  })

  test('DB-ART-03 every photo of the real data has a credit with no markup, address, "(talk)" or sentence cut off mid-word [REQ-03][REQ-13]', () => {
    let photos = 0
    let changed = 0
    for (const f of fs.readdirSync(path.join(ROOT, 'data/layers')).filter((n) => n.endsWith('.json'))) {
      const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/layers', f), 'utf8'))
      const recs = Array.isArray(d) ? d : (d.places ?? d.records ?? [])
      for (const r of recs) {
        for (const p of r.photos ?? []) {
          photos++
          const a = cleanArtist(p.artist, p.page)
          if (a !== p.artist) changed++
          assert.ok(a.length >= 1 && a.length <= 80, `${JSON.stringify(a)} from ${JSON.stringify(p.artist)}`)
          assert.ok(!/[{}<>@]|talk\)|https?:|www\.|No machine-readable|^mw-|&(?:amp|lt|gt|quot|nbsp);/i.test(a), `${JSON.stringify(a)} from ${JSON.stringify(p.artist)}`)
          assert.ok(!/^(?:photo(?:graph)?\s+by|photo:)/i.test(a), `${JSON.stringify(a)}`)
          // Not a sentence the upstream cut at 80 characters: either short, or cut by a rule above.
          assert.ok(a === p.artist ? a.length < 76 : true, `${JSON.stringify(a)} is a cut-off sentence`)
          assert.equal(a, a.trim())
          assert.ok(!/\s{2,}/.test(a), JSON.stringify(a))
        }
      }
    }
    assert.ok(photos > 17000, `${photos} photos read`)
    assert.ok(changed > 100 && changed < 600, `${changed} credits tidied`)
  })

  test('DB-ART-04 the build writes the tidy credit into the database; the pinned fixtures keep the real data\'s credits as they are [REQ-03][REQ-13]', () => {
    const credits = (out) => {
      const db = new DatabaseSync(path.join(out, 'raw', fs.readdirSync(path.join(out, 'raw')).find((f) => f.endsWith('.db'))), { readOnly: true })
      try {
        return db.prepare('SELECT DISTINCT artist FROM photos ORDER BY artist').all().map((r) => r.artist)
      } finally {
        db.close()
      }
    }
    const name = 'artist-test'
    const dir = scratch(name)
    try {
      const plain = buildFixture('v1', path.join(dir, 'plain'))
      assert.ok(credits(plain.outDir).includes('Photograph by Mike Peel (www.mikepeel.net).'))
      const tidy = buildFixture('v1', path.join(dir, 'tidy'), { tidyCredits: true })
      assert.ok(credits(tidy.outDir).includes('Mike Peel'))
      assert.ok(!credits(tidy.outDir).some((a) => /talk\)|@|\{|Photograph by/.test(a)))
      assert.notEqual(plain.manifest.contentHash, tidy.manifest.contentHash)
    } finally {
      removeScratch(name)
    }
  })
})
