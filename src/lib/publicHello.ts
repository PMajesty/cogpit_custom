declare global {
  interface Window {
    /** One public handshake shared between the early page script and the application bundle. */
    __cogpitPublicHello?: Promise<Response | null>
  }
}

export function requestPublicHello(): Promise<Response> {
  return fetch("/api/hello", {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    priority: "high",
    headers: { "X-Cogpit-Client": "1" },
  })
}
