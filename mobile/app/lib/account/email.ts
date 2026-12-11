// An email address on the screen (release check of 0.7.2, where an address ran off the Settings row and broke mid-word,
// "…invali / d", in the Menu and on Account). Two ways, one rule (ux.md section 0, "An email address"):
//  - in a sentence it is shown whole and may break only after the @ or before a dot (emailPieces);
//  - in a row (Settings, Menu) it stays on one line and, when too long, shortens in the middle: the name before the @
//    gives way first and the @ with the domain stays (emailSplit), so "release.check.07…@example.invalid".
// The middle, not the end: the start says whose address it is and the domain which account it is, and both are what a
// person checks; an end cut ("release.check.0712@exam…") loses the domain, which tells two of one person's addresses
// apart. The whole address stays in the text, so a screen reader reads all of it.

/** The address cut where a line may end: after the @, and before each dot. Joined, the pieces are the address. */
export function emailPieces(address: string): string[] {
  const out: string[] = []
  let cur = ''
  for (const ch of address) {
    if (ch === '.' && cur !== '') {
      out.push(cur)
      cur = ''
    }
    cur += ch
    if (ch === '@') {
      out.push(cur)
      cur = ''
    }
  }
  if (cur !== '') out.push(cur)
  return out
}

/** The name before the last @, and the @ with the domain ('' when there is no @). */
export function emailSplit(address: string): { local: string; domain: string } {
  const at = address.lastIndexOf('@')
  return at < 0 ? { local: address, domain: '' } : { local: address.slice(0, at), domain: address.slice(at) }
}
