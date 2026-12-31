import { accessSync, cpSync, rmSync } from 'node:fs'

const source = new URL('../../Frontend/dist/', import.meta.url)
const output = new URL('../dist/', import.meta.url)

accessSync(new URL('index.html', source))
rmSync(output, { recursive: true, force: true })
cpSync(source, output, { recursive: true })
