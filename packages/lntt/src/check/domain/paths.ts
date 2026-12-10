// The functions on paths the rules of lntt check use: they are given, so domain/ imports none. A use
// case gives Effect's Path.

export interface Paths {
  basename(path: string, suffix?: string): string
  dirname(path: string): string
  isAbsolute(path: string): boolean
  join(...paths: string[]): string
  normalize(path: string): string
  relative(from: string, to: string): string
}
