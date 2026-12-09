// A compile-time guard, run by `npm run typecheck` (it has no runtime). core/tsconfig.json has lib ES2023 and
// types [], so a DOM or Node name must not compile here (architecture.md R1). Each line below is an error
// that tsc expects; if a platform type ever leaks in, the directive becomes unused and typecheck fails.

export function platformNamesDoNotCompile(): void {
  // @ts-expect-error no DOM
  void window
  // @ts-expect-error no DOM
  void document
  // @ts-expect-error no timers outside the Clock port
  void setTimeout
  // @ts-expect-error no network outside the HttpPort
  void fetch
  // @ts-expect-error no Node
  void process
  // @ts-expect-error no Node
  void Buffer
  // @ts-expect-error no console, use AppLog
  void console
  // @ts-expect-error no TextEncoder outside ES2023
  void TextEncoder
}
