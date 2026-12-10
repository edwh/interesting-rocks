// What the comment tests need besides the app (comments.md section 8, BE-COMMENT-01 to 05): the server's public side as
// any phone sees it, on the server's own port so the host's request log is left to the app: the place's comments (E46)
// and a report of a comment (E49), each with a device's token (support/photos.ts registers one). No test code lives here.

const serverBase = (): string => `http://127.0.0.1:${process.env.IR_PORT_SERVER}`

export interface PublicComment {
  key: string
  text: string
  credit: string
  day: string
  licence: string
  author: string
  [other: string]: unknown
}

/** The place's comments as any phone gets them (E46). */
export async function placeComments(token: string, placeId: string): Promise<PublicComment[]> {
  const r = await fetch(`${serverBase()}/v1/places/${encodeURIComponent(placeId)}/comments`, { headers: { authorization: `Bearer ${token}` } })
  if (r.status !== 200) throw new Error(`the place's comments: ${r.status} ${await r.text()}`)
  return ((await r.json()) as { comments: PublicComment[] }).comments
}

/** A report of a comment from a phone (E49), signed out: the device's token only. Returns the status. */
export async function flagComment(token: string, key: string, reason: string): Promise<number> {
  const r = await fetch(`${serverBase()}/v1/comments/${encodeURIComponent(key)}/flags`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ reason }),
  })
  await r.arrayBuffer()
  return r.status
}
