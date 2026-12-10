// The owner's published contact (photos.md 9.2: the report dialog and the rules give it), the address the build gave the
// privacy notice (OWNER_CONTACT_EMAIL, mobile/modules/privacy.ts). A build given none shows the placeholder, as the notice does,
// so the gap is plain to see.
import { contact } from '#rocks-privacy'

export function ownerContact(): string {
  return typeof contact === 'string' && contact.trim() !== '' ? contact.trim() : '{contact}'
}
