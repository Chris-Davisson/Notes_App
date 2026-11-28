/** Deep copy of an mdast subtree without `position`, for storage in node attrs and for comparison. */
export function stripPositions<T>(node: T): T {
  return JSON.parse(JSON.stringify(node, (key, value: unknown) => (key === 'position' ? undefined : value))) as T;
}
