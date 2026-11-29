import { describe, it, expect } from 'vitest'

// Validates: Requirements R24.3

const modules = import.meta.glob('./*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const sourceByFile = new Map(
  Object.entries(modules).map(([key, src]) => [key.replace(/^\.\//, ''), src] as const),
)

const sourceFiles = [...sourceByFile.keys()]
  .filter(
    (f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'arbitraries.ts',
  )
  .sort()

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

const forbidden: Array<[string, RegExp]> = [
  ['Date', /\bDate\b/],
  ['Math.random', /\bMath\.random\b/],
  ['window', /\bwindow\b/],
  ['document', /\bdocument\b/],
  ['setTimeout', /\bsetTimeout\b/],
  ['setInterval', /\bsetInterval\b/],
  ['requestAnimationFrame', /\brequestAnimationFrame\b/],
]

describe('core source purity (R24.3)', () => {
  it('finds the expected non-test source files', () => {
    expect(sourceFiles.length).toBeGreaterThan(0)
    for (const name of [
      'config.ts',
      'filter.ts',
      'index.ts',
      'signals.ts',
      'types.ts',
      'validate.ts',
    ]) {
      expect(sourceFiles).toContain(name)
    }
  })

  describe.each(forbidden)('no reference to %s', (name, pattern) => {
    it.each(sourceFiles)(`%s does not reference ${name}`, (file) => {
      const code = stripComments(sourceByFile.get(file) ?? '')
      expect(pattern.test(code), `${file} references ${name}`).toBe(false)
    })
  })
})
