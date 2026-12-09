// The label a phone gives itself when it registers (api.md E02: the phone model, never a person's name, at most 40
// characters). There is no native model call in this app, so it is read from the WebView's user agent when that still
// carries one. Chrome reduces the model to a bare "K" in recent versions, and then there is no label: the account page says
// "Unnamed device".

/** The model named in an Android user agent, or undefined. Never throws. */
export function phoneLabel(userAgent: string | undefined): string | undefined {
  if (typeof userAgent !== 'string') return undefined
  const m = /Android [\d.]+; ([^;)]+)/.exec(userAgent)
  if (!m) return undefined
  const model = m[1]!
    .replace(/\s+Build\/\S+$/, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
  if (model.length < 2 || model === 'K' || /^generic$/i.test(model)) return undefined
  return model.slice(0, 40)
}
