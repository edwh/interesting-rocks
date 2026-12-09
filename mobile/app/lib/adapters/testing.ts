// Helpers for adapter tests (no test code lives in the adapters themselves).

/**
 * A stand-in for a Capacitor plugin object: it answers every property, `then` included, with a function, as a real
 * plugin proxy does. An adapter that returned it from a promise would hang; one that wraps it in {p} works.
 */
export function pluginProxy<T extends object>(methods: T): T {
  return new Proxy(methods, {
    get(target, prop, receiver) {
      if (prop in target) return Reflect.get(target, prop, receiver)
      if (typeof prop === 'symbol') return undefined
      return () => new Promise(() => undefined) // a real proxy's `then` would swallow the promise chain
    },
  })
}
