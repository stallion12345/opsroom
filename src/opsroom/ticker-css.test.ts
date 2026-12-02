/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Validates: Requirements 5.1, 5.2, 5.3

const cssSource = readFileSync(new URL('../App.css', import.meta.url), 'utf8')
const css = cssSource.replace(/\/\*[\s\S]*?\*\//g, '')

/** Returns the text between the braces that open at `openIndex`, using brace matching. */
function bodyFrom(openIndex: number): string {
  let depth = 0
  for (let i = openIndex; i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}') {
      depth--
      if (depth === 0) return css.slice(openIndex + 1, i)
    }
  }
  throw new Error('Unbalanced braces in App.css')
}

/** Bodies of every block whose prelude matches `prelude` exactly (after whitespace normalisation). */
function blocksIn(source: string, prelude: RegExp): string[] {
  const out: string[] = []
  const re = /([^{}]+)\{/g
  let m: RegExpExecArray | null
  while ((m = re.exec(source)) !== null) {
    if (prelude.test(m[1].trim().replace(/\s+/g, ' '))) {
      const open = m.index + m[0].length - 1
      let depth = 0
      for (let i = open; i < source.length; i++) {
        if (source[i] === '{') depth++
        else if (source[i] === '}') {
          depth--
          if (depth === 0) {
            out.push(source.slice(open + 1, i))
            break
          }
        }
      }
    }
  }
  return out
}

function topLevelRules(selector: string): string[] {
  // Only rules outside any @media block.
  const mediaStripped = removeAtBlocks(css)
  return blocksIn(mediaStripped, new RegExp(`^${escape(selector)}$`))
}

function removeAtBlocks(source: string): string {
  let result = ''
  let i = 0
  while (i < source.length) {
    const at = source.indexOf('@media', i)
    if (at === -1) {
      result += source.slice(i)
      break
    }
    result += source.slice(i, at)
    const open = source.indexOf('{', at)
    const body = bodyFrom(open)
    i = open + body.length + 2
  }
  return result
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function reducedMotionBodies(): string[] {
  const out: string[] = []
  const re = /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g
  let m: RegExpExecArray | null
  while ((m = re.exec(css)) !== null) {
    out.push(bodyFrom(m.index + m[0].length - 1))
  }
  return out
}

describe('ticker CSS', () => {
  it('disables the ticker-lines animation under reduced motion', () => {
    const bodies = reducedMotionBodies()
    expect(bodies.length).toBeGreaterThan(0)
    const found = bodies.some((b) =>
      blocksIn(b, /^\.ticker-lines$/).some((rule) => /animation\s*:\s*none\s*;?/.test(rule)),
    )
    expect(found).toBe(true)
  })

  it('keeps lines reachable under reduced motion with overflow: auto', () => {
    const found = reducedMotionBodies().some((b) =>
      blocksIn(b, /^\.ticker-scroll$/).some((rule) => /overflow\s*:\s*auto\s*;?/.test(rule)),
    )
    expect(found).toBe(true)
  })

  it.each(['.ticker-scroll:hover .ticker-lines', '.ticker-scroll:focus-within .ticker-lines'])(
    'pauses the animation for %s',
    (selector) => {
      const rules = topLevelRules(selector)
      expect(rules.length).toBeGreaterThan(0)
      expect(rules.some((r) => /animation-play-state\s*:\s*paused\s*;?/.test(r))).toBe(true)
    },
  )

  it('animates .ticker-lines with a keyframes name defined in the file', () => {
    const rules = topLevelRules('.ticker-lines')
    const decl = rules
      .map((r) => /(?:^|[;\s])animation\s*:\s*([^;]+);?/.exec(r))
      .find((x) => x !== null)
    expect(decl).toBeTruthy()
    const names = [...css.matchAll(/@keyframes\s+([\w-]+)/g)].map((x) => x[1])
    const tokens = decl![1].trim().split(/\s+/)
    expect(tokens.some((t) => names.includes(t))).toBe(true)
  })
})
