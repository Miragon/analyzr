/**
 * The router lays validateSearch's answer over the raw search: a parameter the parser leaves out
 * would reach the page as the URL has it (`?process=2019` as a number). So every parameter of the
 * URL that `parsed` does not hold is given as undefined, which the router drops.
 */
export function onlyParsed<T extends object>(search: Record<string, unknown>, parsed: T): T {
  return { ...Object.fromEntries(Object.keys(search).map((key) => [key, undefined])), ...parsed };
}
