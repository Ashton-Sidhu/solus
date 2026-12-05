
import { app } from 'electron'
import { createRequire } from 'node:module'
import { startCompileCache } from './compile-cache'

startCompileCache(app.isPackaged)
createRequire(import.meta.url)('./index.js')
