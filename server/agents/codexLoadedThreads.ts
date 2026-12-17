/** The loaded-thread list can span several pages in a long-lived account. */
export async function isThreadLoaded(
  client: { call<T>(method: string, params: Record<string, unknown>): Promise<T> },
  id: string,
): Promise<boolean> {
  let cursor: string | null = null
  do {
    const page: { data: string[]; nextCursor?: string | null } = await client.call("thread/loaded/list", { cursor })
    if (page.data.includes(id)) return true
    cursor = page.nextCursor ?? null
  } while (cursor)
  return false
}
